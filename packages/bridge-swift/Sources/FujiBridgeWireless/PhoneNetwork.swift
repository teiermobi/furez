#if os(iOS)
import Foundation
import FujiBridgeCore
import NetworkExtension

/// Moves this iPhone onto the camera's Wi-Fi. iOS asks the person, and goes back to the usual network by itself when the
/// configuration is removed. Needs the Hotspot Configuration entitlement and NSLocalNetworkUsageDescription.
public actor PhoneNetwork: CameraNetworkAccess {
    /// So long the camera may take to close its network after the last word.
    private static let closing: Duration = .seconds(20)

    private let note: @Sendable (String) -> Void
    /// The network is wanted again and again. iOS asks somebody only the first time, as long as it knows the network.
    private let isKept: @Sendable () -> Bool
    private var watch: WiFiWatch?
    private var joins = 0

    public init(note: @escaping @Sendable (String) -> Void = { _ in }, isKept: @escaping @Sendable () -> Bool = { false }) {
        self.note = note
        self.isKept = isKept
    }

    /// iOS keeps a configuration until somebody removes it. After a crash that is the next start of the app: the phone
    /// must not go to the camera's network by itself. iOS names only the networks this app has set up.
    public static func forgetLeftovers() async {
        let manager = NEHotspotConfigurationManager.shared
        for name in await manager.configuredSSIDs() { manager.removeConfiguration(forSSID: name) }
    }

    public func join(_ network: CameraNetwork) async throws {
        let configuration = network.passphrase.isEmpty
            ? NEHotspotConfiguration(ssid: network.name)
            : NEHotspotConfiguration(ssid: network.name, passphrase: network.passphrase, isWEP: false)
        // "Once" ends by itself after some seconds: iOS leaves a network without internet that it is not to remember.
        configuration.joinOnce = false
        // The camera hides its network when it has a passphrase.
        configuration.hidden = !network.passphrase.isEmpty
        joins += 1
        watch = watch ?? WiFiWatch(note: note)
        do {
            try await NEHotspotConfigurationManager.shared.apply(configuration)
            note("Photos: joined")
        } catch let error as NSError where error.domain == NEHotspotConfigurationErrorDomain {
            switch NEHotspotConfigurationError(rawValue: error.code) {
            case .alreadyAssociated: note("Photos: was already joined")
            case .userDenied: throw BridgeError.networkJoinFailed("Das Verbinden wurde abgelehnt")
            default:
                note("Photos: not joined, code \(error.code)")
                throw BridgeError.networkJoinFailed("iOS findet es nicht")
            }
        }
        watch?.begin()
    }

    /// Without its configuration iOS leaves a network at once, and asks again before it joins it the next time. A network that
    /// is kept is left because the camera closes it.
    public func leave(_ network: CameraNetwork) {
        guard isKept(), let watch else { return remove(network) }
        let (own, start) = (joins, ContinuousClock.now)
        Task {
            let isGone = await watch.isGone(within: Self.closing)
            // Joined once more in the meantime.
            guard own == joins else { return }
            guard isGone else {
                note("Photos: the camera leaves its network open")
                return remove(network)
            }
            self.watch = nil
            note(String(format: "Photos: off the camera's network after %.1f s", (ContinuousClock.now - start) / .seconds(1)))
        }
    }

    private func remove(_ network: CameraNetwork) {
        watch = nil
        NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: network.name)
        note("Photos: back to the usual network")
    }

    public func socket(within limit: Duration) async throws -> any CameraSocket {
        try await NetworkSocket.open(within: limit)
    }
}
#endif
