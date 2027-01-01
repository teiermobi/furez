import Foundation

/// How a failure and a time read in the log: numbers and reasons, never a name or a value.
enum PhotoNote {
    static func seconds(since start: ContinuousClock.Instant) -> Double {
        let passed = (ContinuousClock.now - start).components
        return Double(passed.seconds) + Double(passed.attoseconds) / 1e18
    }

    static func word(_ error: any Error) -> String {
        switch error {
        // These details name numbers and reasons only.
        case BridgeError.ptp(let operation, let response): "\(operation.hex) answered \(response.hex)"
        case BridgeError.malformed(let detail), BridgeError.networkJoinFailed(let detail): detail
        case let error as BridgeError: error.kind
        case let error as LinkError: "\(error)"
        default: "\(type(of: error))"
        }
    }
}
