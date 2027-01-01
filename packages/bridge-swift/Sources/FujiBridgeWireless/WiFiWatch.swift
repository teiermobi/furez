import Foundation
import Network

/// Writes down when Wi-Fi comes and goes while the photos are open. Whether this device has an address on the camera's
/// network is a yes or no; neither the address nor the network is named.
final class WiFiWatch: @unchecked Sendable {
    /// 192.168.0
    private static let network: UInt32 = 0xC0A800

    private let monitor = NWPathMonitor(requiredInterfaceType: .wifi)
    private let lock = NSLock()
    private var isAway = false

    init(note: @escaping @Sendable (String) -> Void) {
        monitor.pathUpdateHandler = { [weak self] path in
            note("Photos: Wi-Fi \(Self.words(for: path))")
            if path.status != .satisfied || !Self.hasAddress { self?.lock.withLock { self?.isAway = true } }
        }
        monitor.start(queue: DispatchQueue(label: "wifi-watch"))
    }

    deinit { monitor.cancel() }

    /// True as soon as this device has been off the camera's network once. Not asked by the address alone: some networks at
    /// home have the same ones.
    func isGone(within limit: Duration) async -> Bool {
        let end = ContinuousClock.now + limit
        while !(lock.withLock { isAway }), ContinuousClock.now < end { try? await Task.sleep(for: .milliseconds(300)) }
        return lock.withLock { isAway }
    }

    /// From now on it counts: until here it was on its way there.
    func begin() { lock.withLock { isAway = false } }

    private static func words(for path: NWPath) -> String {
        guard path.status != .satisfied else {
            return "is there, \(hasAddress ? "with" : "without") an address like those of the camera"
        }
        let reason = switch path.unsatisfiedReason {
        case .notAvailable: "not available"
        case .wifiDenied: "not allowed"
        case .localNetworkDenied: "local network not allowed"
        default: "no reason given"
        }
        return "is gone, \(reason)"
    }

    private static var hasAddress: Bool {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return false }
        defer { freeifaddrs(first) }
        return sequence(first: first) { $0?.pointee.ifa_next }.contains { entry in
            guard let address = entry?.pointee.ifa_addr, address.pointee.sa_family == UInt8(AF_INET) else { return false }
            let own = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr }
            return UInt32(bigEndian: own) >> 8 == network
        }
    }
}
