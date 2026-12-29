import Foundation

/// Who the camera is and whether it is in the USB mode that exposes settings.
public struct CameraStatus: Codable, Equatable, Sendable {
    public var manufacturer: String
    public var model: String
    public var firmware: String
    public var serialNumber: String
    public var vendorExtension: String
    public var usbMode: USBModeStatus
    public var advertisesSlotSelector: Bool
    public var advertisesObjectTransfer: Bool
    /// Model name of the attached lens ("XF23mmF2.8 R WR"), never its serial number. Best effort: nil when the body
    /// does not tell. Optional, like the next field, so JSON from older bridges still decodes.
    public var lens: String?
    /// The lens-name candidates the body advertises ("0xD36D"), for diagnosis.
    public var advertisedLensProperties: [String]?

    public init(deviceInfo: DeviceInfo, usbMode: FujiUSBMode, lens: String? = nil) {
        manufacturer = deviceInfo.manufacturer
        model = deviceInfo.model
        firmware = deviceInfo.deviceVersion
        serialNumber = deviceInfo.serialNumber
        vendorExtension = deviceInfo.vendorExtensionDescription
        self.usbMode = USBModeStatus(usbMode)
        advertisesSlotSelector = deviceInfo.advertises(DevicePropertyCode.fujiSlotSelector)
        advertisesObjectTransfer = deviceInfo.advertises(PTPOperationCode.getObject)
            && deviceInfo.advertises(PTPOperationCode.sendObject)
        self.lens = lens
        advertisedLensProperties = DevicePropertyCode.fujiLensNameCandidates.filter { deviceInfo.advertises($0) }.map(\.hex)
    }
}

/// What one lens-name candidate answered, for diagnosis. Never the value itself: it holds the lens serial number.
public struct LensProbe: Equatable, Sendable {
    public var code: String
    public var advertised: Bool
    public var response: String
    public var accepted: Bool
    /// Comma-separated fields in the value if it decoded as a PTP string; nil if it was refused or no PTP string.
    public var fields: Int?
    /// The model name `LensName` found in the value.
    public var name: String?
}

public struct USBModeStatus: Codable, Equatable, Sendable {
    public var raw: Int?
    public var label: String
    public var allowsSettingsAccess: Bool

    public init(_ mode: FujiUSBMode) {
        raw = mode.raw.map(Int.init)
        label = mode.label
        allowsSettingsAccess = mode.allowsSettingsAccess
    }
}

/// One custom slot (C1…C7) exactly as the camera reports it. Values are raw u16 keyed by property code ("0xD192");
/// translating them into recipe values is the domain codec's job, never the bridge's.
public struct SlotSnapshot: Codable, Equatable, Sendable {
    public var index: Int
    public var name: String?
    public var values: [String: Int]
    /// Properties the camera refused, with the response code ("0xD198": "0x200A").
    public var refused: [String: String]

    public init(index: Int, name: String?, values: [String: Int], refused: [String: String]) {
        self.index = index
        self.name = name
        self.values = values
        self.refused = refused
    }

    public var label: String { "C\(index)" }
}

/// The settings file as read from the camera.
public struct SettingsFileRead: Sendable, Equatable {
    public var data: Data
    /// ObjectCompressedSize from GetObjectInfo(0). Informational: whether the X-E5 reports it truthfully is a spike question.
    public var announcedSize: Int?
}

/// The outcome of sending a settings file back: the file before, the file read back after, and every offset where
/// the read-back differs from what was sent. Which of those are the camera's own bookkeeping is for the caller to judge.
public struct RestoreReport: Sendable, Equatable {
    public var before: Data
    public var sent: Data
    public var after: Data
    public var differingOffsets: [Int]
}

/// One raw value to write into the selected custom slot.
public struct SlotWrite: Codable, Equatable, Sendable {
    /// Property code as hex string, "0xD192".
    public var code: String
    public var value: Int

    public init(code: String, value: Int) {
        self.code = code
        self.value = value
    }
}

/// What a slot write did: each write's answer (in order, ending at the first refusal) and the slot read back.
public struct SlotWriteReport: Codable, Equatable, Sendable {
    public var index: Int
    public var results: [SlotWriteResult]
    public var completed: Bool
    public var after: SlotSnapshot
}

public struct SlotWriteResult: Codable, Equatable, Sendable {
    public var code: String
    public var value: Int
    public var response: String
    public var accepted: Bool
}

/// What the camera answered when the slot selector was set to a value.
public struct SelectorProbe: Codable, Equatable, Sendable {
    public var value: Int
    public var response: String
    public var accepted: Bool
}
