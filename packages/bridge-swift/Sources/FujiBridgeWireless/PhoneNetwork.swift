#if os(iOS)
import Foundation
import FujiBridgeCore
import NetworkExtension

/// Moves this iPhone onto the camera's Wi-Fi. iOS asks the person each time, and goes back to the usual network by
/// itself when the configuration is removed or the app is left. Needs the Hotspot Configuration entitlement and
/// NSLocalNetworkUsageDescription.
public actor PhoneNetwork: CameraNetworkAccess {
    private let note: @Sendable (String) -> Void

    public init(note: @escaping @Sendable (String) -> Void = { _ in }) { self.note = note }

    public func join(_ network: CameraNetwork) async throws {
        let configuration = network.passphrase.isEmpty
            ? NEHotspotConfiguration(ssid: network.name)
            : NEHotspotConfiguration(ssid: network.name, passphrase: network.passphrase, isWEP: false)
        configuration.joinOnce = true
        // The camera hides its network when it has a passphrase.
        configuration.hidden = !network.passphrase.isEmpty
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
    }

    public func leave(_ network: CameraNetwork) {
        NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: network.name)
        note("Photos: back to the usual network")
    }

    public func socket(within limit: Duration) async throws -> any CameraSocket {
        try await NetworkSocket.open(within: limit)
    }
}
#endif
