#if os(macOS)
import CoreWLAN
import Foundation
import FujiBridgeCore

/// Moves this Mac onto the camera's Wi-Fi with the system's own `networksetup`, which needs no further permission. The
/// camera hides its network, so it cannot be chosen from a list: asked for by name, macOS looks for it directly. This
/// way is known to work with an X-E5 1.12 (fujikit issue 21).
public actor MacNetwork: CameraNetworkAccess {
    private static let tool = "/usr/sbin/networksetup"
    private static let attempts = 4
    private static let pause: Duration = .seconds(3)
    private static let off: Duration = .seconds(1)

    private let note: @Sendable (String) -> Void

    public init(note: @escaping @Sendable (String) -> Void = { _ in }) { self.note = note }

    public func join(_ network: CameraNetwork) async throws {
        guard let interface = CWWiFiClient.shared().interface(), let device = interface.interfaceName else {
            throw BridgeError.networkJoinFailed("Dieser Mac hat kein WLAN")
        }
        if !interface.powerOn() { _ = try await Self.run(["-setairportpower", device, "on"]) }
        let arguments = ["-setairportnetwork", device, network.name] + (network.passphrase.isEmpty ? [] : [network.passphrase])
        for attempt in 1...Self.attempts {
            // It ends with 0 even when it fails; what it prints decides.
            let answer = try await Self.run(arguments)
            if answer.isEmpty { return note("Photos: joined at attempt \(attempt)") }
            // The network takes a few seconds to answer after the camera has opened it.
            note("Photos: not joined at attempt \(attempt)\(answer.contains("Could not find network") ? ", network not found" : "")")
            if attempt < Self.attempts { try await Task.sleep(for: Self.pause) }
        }
        throw BridgeError.networkJoinFailed("macOS findet es nicht")
    }

    /// macOS does not say which network it was on, but goes back to it by itself once Wi-Fi starts again. The camera's
    /// network is forgotten, so the Mac never moves there on its own.
    public func leave(_ network: CameraNetwork) async {
        guard let device = CWWiFiClient.shared().interface()?.interfaceName else { return }
        _ = try? await Self.run(["-setairportpower", device, "off"])
        _ = try? await Self.run(["-removepreferredwirelessnetwork", device, network.name])
        try? await Task.sleep(for: Self.off)
        _ = try? await Self.run(["-setairportpower", device, "on"])
        note("Photos: back to the usual network")
    }

    public func socket(within limit: Duration) async throws -> any CameraSocket {
        try await NetworkSocket.open(within: limit)
    }

    /// Arguments go straight to the tool, no shell. Its answer can name the network and never goes into a log.
    private static func run(_ arguments: [String]) async throws -> String {
        try await withCheckedThrowingContinuation { continuation in
            let process = Process()
            let output = Pipe()
            process.executableURL = URL(fileURLWithPath: tool)
            process.arguments = arguments
            process.standardOutput = output
            process.standardError = output
            process.terminationHandler = { _ in
                let data = (try? output.fileHandleForReading.readToEnd()) ?? Data()
                continuation.resume(returning: String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
            }
            do { try process.run() } catch { continuation.resume(throwing: error) }
        }
    }
}
#endif
