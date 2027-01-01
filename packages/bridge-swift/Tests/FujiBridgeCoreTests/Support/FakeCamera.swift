import Foundation
@testable import FujiBridgeCore

/// A scripted X-E5 behind the PTP transport. It enforces the rules the real camera taught us:
/// the slot selector only accepts 1…slotCount, and a settings restore in a session that already downloaded the
/// file is refused with AccessDenied.
actor FakeCamera: PTPTransport {
    struct Call: Equatable {
        var operation: PTPOperationCode
        var parameters: [UInt32]
        var dataOut: Data?
    }

    var model = "X-E5"
    var firmware = "1.12"
    var usbMode: UInt16? = 6
    /// What GetDevicePropDesc answers for the USB mode; nil: the body does not know the operation.
    var usbModeDescription: DevicePropDesc?
    var slotCount = 7
    var selector: UInt16 = 3
    var slotNames: [Int: String] = [1: "Classic Neg", 2: ""]
    var slotValues: [Int: [UInt16: UInt16]] = [:]
    var refusedProperties: Set<UInt16> = [0xD198]
    var settingsFile: Data
    /// Bytes the camera writes itself after a restore (offset → value), like the X-E5's counters.
    var bookkeepingAfterRestore: [Int: UInt8] = [:]
    /// Simulates a camera that stores something different from what it was sent.
    var corruptRestore: (@Sendable (Data) -> Data)?
    /// What the camera answers to a file whose sum is wrong, as in every part of an update.
    var refusal: PTPResponseCode = .generalError
    /// Files it refused as settings.
    private(set) var refusedFiles: [Data] = []
    /// Whether DeviceInfo lists 0xD36D (lens name and serial).
    var advertisesLens = false
    /// The data phase of a 0xD36D read; nil: the body refuses it with 0x200A.
    var lensData: Data?
    /// Reading 0xD36D fails as a command, as a timeout would.
    var lensReadFails = false

    private(set) var calls: [Call] = []
    private(set) var sessionClosures = 0
    private var downloadedInSession = false
    private var pendingObjectInfo: Data?

    init(settingsFile: Data) {
        self.settingsFile = settingsFile
    }

    func configure(_ change: @Sendable (isolated FakeCamera) -> Void) { change(self) }

    func send(_ operation: PTPOperationCode, parameters: [UInt32], dataOut: Data?) async throws -> PTPReply {
        calls.append(Call(operation: operation, parameters: parameters, dataOut: dataOut))
        switch operation {
        case .getDeviceInfo:
            return PTPReply(response: .ok, data: deviceInfo().encoded())
        case .getDevicePropValue:
            let code = UInt16(parameters.first ?? 0)
            if code == DevicePropertyCode.fujiLensNameAndSerial.rawValue, lensReadFails {
                throw BridgeError.timeout(operation: operation, seconds: 20)
            }
            return getProperty(code)
        case .setDevicePropValue:
            return setProperty(UInt16(parameters.first ?? 0), dataOut ?? Data())
        case .getDevicePropDesc:
            guard let usbModeDescription else { return PTPReply(response: .operationNotSupported) }
            guard parameters == [UInt32(DevicePropertyCode.fujiUSBMode.rawValue)] else {
                return PTPReply(response: .devicePropNotSupported)
            }
            return PTPReply(response: .ok, data: usbModeDescription.encoded())
        case .getObjectInfo:
            guard parameters == [0], usbMode == 6 else { return PTPReply(response: .invalidObjectHandle) }
            return PTPReply(response: .ok, data: FujiCamera.objectInfo(size: settingsFile.count))
        case .getObject:
            guard parameters == [0], usbMode == 6 else { return PTPReply(response: .invalidObjectHandle) }
            downloadedInSession = true
            return PTPReply(response: .ok, data: settingsFile)
        case .sendObjectInfo:
            guard !downloadedInSession else { return PTPReply(response: .accessDenied) }
            pendingObjectInfo = dataOut
            return PTPReply(response: .ok)
        case .sendObject:
            guard pendingObjectInfo != nil, let dataOut else { return PTPReply(response: .generalError) }
            if dataOut.dropFirst(0xA8).starts(with: "FZP1".utf8) {
                refusedFiles.append(dataOut)
                pendingObjectInfo = nil
                return PTPReply(response: refusal)
            }
            var stored = corruptRestore?(dataOut) ?? dataOut
            for (offset, value) in bookkeepingAfterRestore { stored[offset] = value }
            settingsFile = stored
            pendingObjectInfo = nil
            return PTPReply(response: .ok)
        default:
            return PTPReply(response: .operationNotSupported)
        }
    }

    func closeSession() async {
        sessionClosures += 1
        downloadedInSession = false
    }

    func operations() -> [PTPOperationCode] { calls.map(\.operation) }

    private func deviceInfo() -> DeviceInfo {
        DeviceInfo(standardVersion: 100, vendorExtensionID: 0xE, vendorExtensionVersion: 100,
                   vendorExtensionDescription: "fujifilm.co.jp: 1.0;", functionalMode: 0,
                   operationsSupported: [0x1001, 0x1008, 0x1009, 0x100C, 0x100D, 0x1015, 0x1016],
                   eventsSupported: [], propertiesSupported: [0xD16E, 0xD18C, 0xD18D] + (advertisesLens ? [0xD36D] : []),
                   captureFormats: [], imageFormats: [0x3801],
                   manufacturer: "FUJIFILM", model: model, deviceVersion: firmware, serialNumber: "12345678ABCD")
    }

    private func getProperty(_ code: UInt16) -> PTPReply {
        switch code {
        case DevicePropertyCode.fujiUSBMode.rawValue:
            guard let usbMode else { return PTPReply(response: .devicePropNotSupported) }
            return u16Reply(usbMode)
        case DevicePropertyCode.fujiSlotSelector.rawValue:
            guard usbMode == 6 else { return PTPReply(response: .devicePropNotSupported) }
            return u16Reply(selector)
        case DevicePropertyCode.fujiSlotName.rawValue:
            return PTPReply(response: .ok, data: (try? PTPString.encode(slotNames[Int(selector)] ?? "")) ?? Data())
        case DevicePropertyCode.fujiLensNameAndSerial.rawValue:
            guard let lensData else { return PTPReply(response: .devicePropNotSupported) }
            return PTPReply(response: .ok, data: lensData)
        default:
            guard !refusedProperties.contains(code) else { return PTPReply(response: .devicePropNotSupported) }
            return u16Reply(slotValues[Int(selector)]?[code] ?? UInt16(selector) * 100 + (code & 0xFF))
        }
    }

    private func setProperty(_ code: UInt16, _ data: Data) -> PTPReply {
        guard usbMode == 6 else { return PTPReply(response: .devicePropNotSupported) }
        if code == DevicePropertyCode.fujiSlotName.rawValue {
            guard let name = try? PTPString.decode(data) else { return PTPReply(response: .generalError) }
            // An X-E5 keeps the name it has when it is to have none.
            if name.isEmpty { return PTPReply(response: .ok) }
            if slotNames[Int(selector)] ?? "" == "" { slotValues[Int(selector)] = [0xD192: 1] }
            slotNames[Int(selector)] = name
            return PTPReply(response: .ok)
        }
        if code != DevicePropertyCode.fujiSlotSelector.rawValue {
            var reader = ByteReader(data)
            guard let value = try? reader.u16(), !refusedProperties.contains(code) else { return PTPReply(response: .devicePropNotSupported) }
            // Like the real bodies: with D-Range Priority on, DR and tones are locked (ILFforever docs/protocol.md).
            let priority = slotValues[Int(selector)]?[0xD191] ?? 0
            if priority != 0, [0xD190, 0xD19D, 0xD19E].contains(code) { return PTPReply(response: .invalidDevicePropValue) }
            slotValues[Int(selector), default: [:]][code] = value
            return PTPReply(response: .ok)
        }
        var reader = ByteReader(data)
        guard let value = try? reader.u16() else { return PTPReply(response: .generalError) }
        guard (1...UInt16(slotCount)).contains(value) else { return PTPReply(response: .devicePropNotSupported) }
        selector = value
        return PTPReply(response: .ok)
    }

    private func u16Reply(_ value: UInt16) -> PTPReply {
        var writer = ByteWriter()
        writer.u16(value)
        return PTPReply(response: .ok, data: writer.data)
    }
}

enum Fixtures {
    static let xe5FileSize = 70_524

    /// A synthetic X-E5 settings file: header, model, serial, deterministic body, valid checksum (byte sum from 0x122).
    static func settingsFile(model: String = "X-E5", size: Int = xe5FileSize) -> Data {
        var bytes = [UInt8](repeating: 0, count: size)
        for (index, byte) in "FUJIFILM".utf8.enumerated() { bytes[index] = byte }
        for (index, byte) in model.utf8.enumerated() { bytes[0x14 + index] = byte }
        for (index, byte) in "12345678ABCD".utf8.enumerated() { bytes[0x34 + index] = byte }
        for offset in 0x200..<size { bytes[offset] = UInt8((offset * 31) % 7) }
        let sum = bytes[0x122...].reduce(0) { $0 + Int($1) } % 0x1_0000
        bytes[0x120] = UInt8(sum & 0xFF)
        bytes[0x121] = UInt8(sum >> 8)
        return Data(bytes)
    }

    /// What a part of an update looks like from outside: settings with a mark where they begin.
    static func updatePart() -> Data {
        var file = settingsFile()
        file.replaceSubrange(0xA8..<0xAC, with: Data("FZP1".utf8))
        return file
    }

    static var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Support
            .deletingLastPathComponent()  // FujiBridgeCoreTests
            .deletingLastPathComponent()  // Tests
            .deletingLastPathComponent()  // bridge-swift
            .deletingLastPathComponent()  // packages
            .deletingLastPathComponent()  // repository
    }

    static func xe5Map() throws -> FSMap {
        try FSMap.load(from: repositoryRoot.appendingPathComponent("packages/domain/maps/fs-map.x-e5.json"))
    }
}

/// A provider that always (or never) has the given camera.
struct FixedProvider: CameraProvider {
    var camera: FujiCamera?
    func camera(waitingUpTo timeout: Duration) async -> FujiCamera? { camera }
}
