import Foundation

/// The GetDeviceInfo dataset, ISO 15740 section 5.5.1.
public struct DeviceInfo: Equatable, Sendable {
    public var standardVersion: UInt16
    public var vendorExtensionID: UInt32
    public var vendorExtensionVersion: UInt16
    public var vendorExtensionDescription: String
    public var functionalMode: UInt16
    public var operationsSupported: [UInt16]
    public var eventsSupported: [UInt16]
    public var propertiesSupported: [UInt16]
    public var captureFormats: [UInt16]
    public var imageFormats: [UInt16]
    public var manufacturer: String
    public var model: String
    public var deviceVersion: String
    public var serialNumber: String

    public static func parse(_ data: Data) throws -> DeviceInfo {
        var reader = ByteReader(data)
        return DeviceInfo(
            standardVersion: try reader.u16(),
            vendorExtensionID: try reader.u32(),
            vendorExtensionVersion: try reader.u16(),
            vendorExtensionDescription: try reader.ptpString(),
            functionalMode: try reader.u16(),
            operationsSupported: try reader.u16Array(),
            eventsSupported: try reader.u16Array(),
            propertiesSupported: try reader.u16Array(),
            captureFormats: try reader.u16Array(),
            imageFormats: try reader.u16Array(),
            manufacturer: try reader.ptpString(),
            model: try reader.ptpString(),
            deviceVersion: try reader.ptpString(),
            serialNumber: try reader.ptpString()
        )
    }

    public func encoded() -> Data {
        var writer = ByteWriter()
        func string(_ text: String) { writer.append((try? PTPString.encode(text)) ?? Data([0])) }
        writer.u16(standardVersion)
        writer.u32(vendorExtensionID)
        writer.u16(vendorExtensionVersion)
        string(vendorExtensionDescription)
        writer.u16(functionalMode)
        writer.u16Array(operationsSupported)
        writer.u16Array(eventsSupported)
        writer.u16Array(propertiesSupported)
        writer.u16Array(captureFormats)
        writer.u16Array(imageFormats)
        string(manufacturer)
        string(model)
        string(deviceVersion)
        string(serialNumber)
        return writer.data
    }

    /// Bodies answer properties they don't advertise (zgrimz docs/01-transport.md): use this for diagnosis, not gating.
    public func advertises(_ property: DevicePropertyCode) -> Bool { propertiesSupported.contains(property.rawValue) }
    public func advertises(_ operation: PTPOperationCode) -> Bool { operationsSupported.contains(operation.rawValue) }
}
