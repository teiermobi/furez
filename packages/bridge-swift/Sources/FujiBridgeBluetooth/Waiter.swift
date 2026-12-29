import FujiBridgeCore

/// One answer CoreBluetooth owes us, with a time limit. The first outcome counts, later ones are ignored.
@MainActor
final class Waiter<Value: Sendable> {
    private var continuation: CheckedContinuation<Value, any Error>?
    private var timer: Task<Void, Never>?

    func wait(_ limit: Duration, asking ask: () -> Void) async throws -> Value {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            timer = Task { [weak self] in
                try? await Task.sleep(for: limit)
                if !Task.isCancelled { self?.finish(.failure(LinkError.timeout)) }
            }
            ask()
        }
    }

    func finish(_ result: Result<Value, any Error>) {
        timer?.cancel()
        continuation?.resume(with: result)
        continuation = nil
    }
}
