import Foundation

/// PTP-over-USB container types, ISO 15740 annex D.
public enum PTPContainerType: UInt16, Sendable {
    case command = 1
    case data = 2
    case response = 3
    case event = 4
}

/// A PTP command container: length, type, operation code, transaction id, up to five parameters.
/// ImageCaptureCore takes exactly these bytes; the data phase goes separately, without a header.
public struct PTPCommand: Equatable, Sendable {
    public static let headerLength = 12
    public static let maximumParameters = 5

    public let operation: PTPOperationCode
    public let parameters: [UInt32]
    public let transactionID: UInt32

    public init(operation: PTPOperationCode, parameters: [UInt32] = [], transactionID: UInt32) {
        precondition(parameters.count <= Self.maximumParameters, "PTP allows at most five parameters")
        self.operation = operation
        self.parameters = parameters
        self.transactionID = transactionID
    }

    public func encoded() -> Data {
        var writer = ByteWriter()
        writer.u32(UInt32(Self.headerLength + 4 * parameters.count))
        writer.u16(PTPContainerType.command.rawValue)
        writer.u16(operation.rawValue)
        writer.u32(transactionID)
        parameters.forEach { writer.u32($0) }
        return writer.data
    }
}

/// A PTP response container as ImageCaptureCore hands it back.
public struct PTPResponse: Equatable, Sendable {
    /// Length and type (6 bytes) precede the code; transaction id and parameters follow it.
    static let codeOffset = 6
    static let minimumLength = 8

    public let code: PTPResponseCode
    public let transactionID: UInt32?
    public let parameters: [UInt32]

    public init(code: PTPResponseCode, transactionID: UInt32? = nil, parameters: [UInt32] = []) {
        self.code = code
        self.transactionID = transactionID
        self.parameters = parameters
    }

    public static func decode(_ data: Data) throws -> PTPResponse {
        guard data.count >= minimumLength else {
            throw BridgeError.malformed("PTP-Antwort mit \(data.count) Bytes ist zu kurz")
        }
        var reader = ByteReader(data, offset: codeOffset)
        let code = PTPResponseCode(rawValue: try reader.u16())
        let transactionID = reader.remaining >= 4 ? try reader.u32() : nil
        var parameters: [UInt32] = []
        while reader.remaining >= 4, parameters.count < PTPCommand.maximumParameters {
            parameters.append(try reader.u32())
        }
        return PTPResponse(code: code, transactionID: transactionID, parameters: parameters)
    }
}

/// What one command returned: the response code and the data-in phase (empty if there was none).
public struct PTPReply: Equatable, Sendable {
    public var response: PTPResponseCode
    public var data: Data

    public init(response: PTPResponseCode, data: Data = Data()) {
        self.response = response
        self.data = data
    }

    public var isOK: Bool { response == .ok }

    /// The data phase as one u16, if the command succeeded and returned at least two bytes.
    public var u16Value: UInt16? {
        guard isOK else { return nil }
        var reader = ByteReader(data)
        return try? reader.u16()
    }
}

/// One PTP command at a time to one camera. Implementations open a session on demand.
public protocol PTPTransport: Sendable {
    /// Sends `operation`; `dataOut` is the raw data-out phase without a container header.
    func send(_ operation: PTPOperationCode, parameters: [UInt32], dataOut: Data?) async throws -> PTPReply
    /// Closes the PTP session; the next command opens a fresh one.
    func closeSession() async
}
