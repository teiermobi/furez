import Foundation

/// Asks the camera over Bluetooth to open its Wi-Fi for photos. Sources: libfuji lib/bluetooth.c, fujikit
/// docs/FUJIFILM-PROTOCOL.md §3.8 (both MIT); an X-E5 1.12 was woken this way in fujikit issue 21.
struct NetworkLaunch {
    /// "Look at pictures". 4 would be remote shooting, and the camera then hands out no photos.
    static let photos = Data([0x03, 0x00])
    static let attempts = 4

    enum State: Equatable {
        case open, opening, closed
        /// Opened by the camera itself, for new pictures. As long as it is, and while it goes up, the camera does not hear
        /// that somebody wants to look at its card: no answer, and nothing comes of it later.
        case handingOut
        case unknown

        var isOpen: Bool { self == .open || self == .handingOut }

        init(_ report: Data) {
            switch [UInt8](report.prefix(2)) {
            case [0x01, 0x80]: self = .open
            case [0x03, 0x80]: self = .handingOut
            case [0x02, 0x80]: self = .opening
            case [0x00, 0x80]: self = .closed
            case let bytes where bytes.count == 1: self = bytes[0] == 1 ? .open : .closed
            default: self = .unknown
            }
        }
    }

    let link: any GattLink
    let patience: Duration
    let retry: Duration
    let note: @Sendable (String) -> Void

    func run() async throws -> CameraNetwork {
        guard await link.has(.networkName), await link.has(.launch), await link.has(.accessPointState) else {
            throw BridgeError.networkJoinFailed("Diese Kamera öffnet ihr WLAN nicht über Bluetooth")
        }
        try await offerRaw()
        let network = try await Self.network(named: link)
        note("Photos: the camera names its network\(network.passphrase.isEmpty ? ", without a passphrase" : "")")
        try await letTheLastOneClose()
        let end = ContinuousClock.now + patience
        for attempt in 1...Self.attempts where ContinuousClock.now < end {
            // A state from before the request says nothing about it.
            await link.forget(.accessPointState)
            try await link.write(Self.photos, to: .launch)
            if try await opened(until: end) {
                note("Photos: network open at attempt \(attempt)")
                return network
            }
            note("Photos: network not opened at attempt \(attempt)")
            if attempt < Self.attempts { try await Task.sleep(for: retry) }
        }
        throw BridgeError.networkBusy
    }

    /// The network of a camera, open or not.
    static func network(named link: any GattLink) async throws -> CameraNetwork {
        guard await link.has(.networkName) else { throw BridgeError.networkJoinFailed("Die Kamera nennt kein WLAN") }
        let name = text(try await link.read(.networkName))
        guard !name.isEmpty else { throw BridgeError.networkJoinFailed("Die Kamera nennt kein WLAN") }
        guard await link.has(.networkPassphrase) else { return CameraNetwork(name: name, passphrase: "") }
        return CameraNetwork(name: name, passphrase: text(try await link.read(.networkPassphrase)))
    }

    /// The network from a moment ago may still be there: whoever joins that one finds it gone. A camera with new pictures
    /// may leave its own open, and then its card can be looked at over that one.
    private func letTheLastOneClose() async throws {
        let start = ContinuousClock.now
        await link.forget(.accessPointState)
        var state = try await shown()
        guard state.isOpen || state == .opening else { return }
        while state != .closed, ContinuousClock.now - start < retry * (state == .open ? 6 : 3) {
            state = try await next().state
        }
        let passed = (ContinuousClock.now - start) / .seconds(1)
        note(String(format: "Photos: the network from before %@ after %.1f s", state == .closed ? "has closed" : "is still open", passed))
        if state == .closed { try await Task.sleep(for: retry) }
    }

    /// False when the camera says no. One that says nothing at all may have opened its network all the same: joining tells.
    private func opened(until end: ContinuousClock.Instant) async throws -> Bool {
        let asked = ContinuousClock.now
        var isShown = false
        while ContinuousClock.now < end {
            let (state, isNews) = try await next()
            if state.isOpen { return true }
            if state != .unknown { isShown = true }
            // Closed from the beginning says only that nothing has happened yet.
            if state == .closed, isNews || ContinuousClock.now - asked >= retry * 5 { return false }
        }
        if !isShown { note("Photos: no word from the camera about its network") }
        return !isShown
    }

    /// The camera reports a change, and a report can get lost. So it is asked as well.
    private func next() async throws -> (state: State, isNews: Bool) {
        do {
            return (State(try await link.next(.accessPointState, within: retry)), true)
        } catch LinkError.timeout {
            return (try await shown(), false)
        }
    }

    private func shown() async throws -> State {
        do {
            return State(try await link.read(.accessPointState))
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            return .unknown
        }
    }

    /// The camera lists RAW files only for someone who asked for them. Older cameras do not know the switch, and
    /// without it the JPEGs still come.
    private func offerRaw() async throws {
        guard await link.has(.rawOverNetwork) else { return note("Photos: no switch for RAW files") }
        do {
            if try await link.read(.rawOverNetwork).first == 1 { return note("Photos: RAW files were already offered") }
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            // Some cameras only take the switch and do not show it.
        }
        do {
            try await link.write(Data([1]), to: .rawOverNetwork)
            note("Photos: RAW files asked for")
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            note("Photos: the camera keeps its RAW files to itself")
        }
    }

    private static func text(_ data: Data) -> String {
        String(decoding: data.prefix { $0 != 0 }, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
