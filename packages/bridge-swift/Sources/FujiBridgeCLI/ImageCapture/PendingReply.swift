import FujiBridgeCore
import os

/// Something in flight that a pulled cable must end at once.
protocol Abortable: Sendable {
    func abort(_ error: BridgeError)
}

/// Joins racing outcomes of one request (the camera's answer, the timeout, the cable being pulled) into exactly one
/// resumption of the waiting caller. Safe to call from any thread.
final class Pending<Value: Sendable>: Abortable, Sendable {
    private enum State: Sendable {
        case waiting
        case armed(CheckedContinuation<Value, any Error>)
        case finished(Result<Value, BridgeError>)
        case consumed
    }

    private let state = OSAllocatedUnfairLock<State>(initialState: .waiting)

    /// Hands over the continuation. Returns false if an outcome arrived first (the continuation is then already resumed).
    func arm(_ continuation: CheckedContinuation<Value, any Error>) -> Bool {
        let early: Result<Value, BridgeError>? = state.withLock { state in
            if case .finished(let result) = state {
                state = .consumed
                return result
            }
            state = .armed(continuation)
            return nil
        }
        guard let early else { return true }
        continuation.resume(with: early.mapError { $0 as any Error })
        return false
    }

    /// The first call wins; later ones are ignored.
    func resolve(_ result: Result<Value, BridgeError>) {
        let continuation: CheckedContinuation<Value, any Error>? = state.withLock { state in
            switch state {
            case .waiting:
                state = .finished(result)
                return nil
            case .armed(let continuation):
                state = .consumed
                return continuation
            case .finished, .consumed:
                return nil
            }
        }
        continuation?.resume(with: result.mapError { $0 as any Error })
    }

    func abort(_ error: BridgeError) {
        resolve(.failure(error))
    }
}

/// One PTP command's outcome.
typealias PendingReply = Pending<PTPReply>
