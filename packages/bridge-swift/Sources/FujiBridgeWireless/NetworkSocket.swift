import Foundation
import FujiBridgeCore
@preconcurrency import Network

/// The TCP connection to the camera, tied to Wi-Fi: the camera's network leads nowhere else, and the system would
/// otherwise look for the address on a network that does.
actor NetworkSocket: CameraSocket {
    private static let host = NWEndpoint.Host("192.168.0.1")
    private static let port: NWEndpoint.Port = 55740
    /// So long this device may be off the camera's network before the connection counts as lost. The system tells of that at
    /// once; an answer that no longer comes would take ten seconds to be missed.
    private static let grace: DispatchTimeInterval = .seconds(2)

    private let connection: NWConnection

    private init(_ connection: NWConnection) { self.connection = connection }

    static func open(within limit: Duration) async throws -> NetworkSocket {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        let parameters = NWParameters(tls: nil, tcp: tcp)
        parameters.requiredInterfaceType = .wifi
        parameters.prohibitExpensivePaths = false
        let connection = NWConnection(host: host, port: port, using: parameters)
        let answer = Once<Void>()
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready: answer.finish(.success(()))
            case .failed(let error): answer.finish(.failure(Self.readable(error)))
            case .cancelled: answer.finish(.failure(BridgeError.photosLost))
            case .waiting(let error):
                // Without permission nothing else will ever come. Any other reason may pass: the address is on its way.
                if connection.currentPath?.unsatisfiedReason == .localNetworkDenied { answer.finish(.failure(BridgeError.localNetworkDenied)) }
                else if case .posix(.ECONNREFUSED) = error { answer.finish(.failure(Self.readable(error))) }
            default: break
            }
        }
        do {
            try await answer.value(within: limit) { connection.start(queue: .global(qos: .userInitiated)) }
        } catch {
            connection.cancel()
            throw error
        }
        let way = Way()
        connection.viabilityUpdateHandler = { [weak connection] isViable in
            guard let turn = way.changed(isViable) else { return }
            DispatchQueue.global().asyncAfter(deadline: .now() + grace) {
                if way.isStillGone(since: turn) { connection?.cancel() }
            }
        }
        return NetworkSocket(connection)
    }

    var ownAddress: UInt32 {
        guard case .hostPort(.ipv4(let address), _)? = connection.currentPath?.localEndpoint else { return 0 }
        return address.rawValue.reduce(0) { $0 << 8 | UInt32($1) }
    }

    func send(_ data: Data, within limit: Duration) async throws {
        let (connection, answer) = (connection, Once<Void>())
        try await answer.value(within: limit) {
            connection.send(content: data, completion: .contentProcessed { error in
                answer.finish(error.map { .failure(Self.readable($0)) } ?? .success(()))
            })
        }
    }

    func receive(_ count: Int, within limit: Duration) async throws -> Data {
        let (connection, answer) = (connection, Once<Data>())
        return try await answer.value(within: limit) {
            connection.receive(minimumIncompleteLength: count, maximumLength: count) { data, _, _, error in
                if let data, data.count == count { answer.finish(.success(data)) }
                else { answer.finish(.failure(error.map(Self.readable) ?? LinkError.failed("the camera closed it"))) }
            }
        }
    }

    func close() { connection.cancel() }

    /// The reason in words, for the log: it says who ended the connection.
    private static func readable(_ error: NWError) -> LinkError {
        switch error {
        case .posix(let code): .failed("posix \(code.rawValue) \(String(cString: strerror(code.rawValue)))")
        case .dns(let code): .failed("dns \(code)")
        case .tls(let code): .failed("tls \(code)")
        default: .failed("network")
        }
    }
}

/// Whether a connection still leads somewhere.
private final class Way: @unchecked Sendable {
    private let lock = NSLock()
    private var turn = 0
    private var isGone = false

    /// The number of this loss. Nothing when there is a way.
    func changed(_ isThere: Bool) -> Int? {
        lock.withLock {
            turn += 1
            isGone = !isThere
            return isGone ? turn : nil
        }
    }

    func isStillGone(since number: Int) -> Bool { lock.withLock { isGone && turn == number } }
}

/// One answer from a system callback, with a time limit. The first outcome counts.
final class Once<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<Value, any Error>?
    private var result: Result<Value, any Error>?

    func value(within limit: Duration, asking ask: () -> Void) async throws -> Value {
        let timer = Task { [self] in
            try? await Task.sleep(for: limit)
            if !Task.isCancelled { finish(.failure(LinkError.timeout)) }
        }
        defer { timer.cancel() }
        return try await withCheckedThrowingContinuation { continuation in
            lock.withLock { self.continuation = continuation }
            ask()
        }
    }

    func finish(_ outcome: Result<Value, any Error>) {
        let waiting = lock.withLock { () -> CheckedContinuation<Value, any Error>? in
            guard result == nil else { return nil }
            result = outcome
            defer { continuation = nil }
            return continuation
        }
        waiting?.resume(with: outcome)
    }
}
