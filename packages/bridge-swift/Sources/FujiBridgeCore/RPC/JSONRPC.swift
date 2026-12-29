import Foundation

/// JSON-RPC 2.0 framing, one message per line on stdin/stdout.
public enum RPCID: Codable, Hashable, Sendable {
    case number(Int)
    case string(String)

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let number = try? container.decode(Int.self) {
            self = .number(number)
        } else {
            self = .string(try container.decode(String.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .number(let number): try container.encode(number)
        case .string(let string): try container.encode(string)
        }
    }
}

/// Standard JSON-RPC error codes, plus one for everything the camera or the bridge reports.
public enum RPCErrorCode {
    public static let parseError = -32700
    public static let invalidRequest = -32600
    public static let methodNotFound = -32601
    public static let invalidParams = -32602
    public static let bridgeError = -32000
}

struct RPCRequestHead: Decodable {
    var jsonrpc: String?
    var id: RPCID?
    var method: String?
}

struct RPCParamsBox<Params: Decodable>: Decodable {
    var params: Params?
}

struct RPCSuccess<Result: Encodable>: Encodable {
    let jsonrpc = "2.0"
    var id: RPCID
    var result: Result
}

struct RPCFailure: Encodable {
    let jsonrpc = "2.0"
    var id: RPCID?
    var error: Body

    struct Body: Encodable {
        var code: Int
        var message: String
        var data: Details?
    }

    struct Details: Encodable {
        var kind: String
    }
}

struct RPCNotification<Params: Encodable>: Encodable {
    let jsonrpc = "2.0"
    var method: String
    var params: Params
}

enum RPCCoding {
    static func encoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }
}
