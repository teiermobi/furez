import Foundation

/// A session speaks from any thread, and before the page listens.
final class Relay: @unchecked Sendable {
  private let lock = NSLock()
  private var current: ((String, [String: Any]) -> Void)?
  var listener: ((String, [String: Any]) -> Void)? {
    get { lock.withLock { current } }
    set { lock.withLock { current = newValue } }
  }

  func send(_ name: String, _ body: [String: Any]) { listener?(name, body) }
}
