import Foundation

/// Asks the camera over Bluetooth to open its Wi-Fi for photos. Sources: libfuji lib/bluetooth.c, fujikit
/// docs/FUJIFILM-PROTOCOL.md §3.8 (both MIT); an X-E5 1.12 was woken this way in fujikit issue 21.
struct NetworkLaunch {
    /// "Look at pictures". 4 would be remote shooting, and the camera then hands out no photos.
    static let photos = Data([0x03, 0x00])
    static let attempts = 4

    enum State: Equatable {
        case open, opening, closed
        /// Opened by the camera itself, for new pictures. The same request then only ends that, without an answer, and no
        /// network opens for the card. But its card can be looked at over this one.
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
    /// The card could not be looked at over the camera's own network: that one has to go.
    var endsItsOwn = false
    let note: @Sendable (String) -> Void

    /// `isItsOwn`: the camera has opened it for new pictures, and it stays up for a minute after the last one.
    func run() async throws -> (network: CameraNetwork, isItsOwn: Bool) {
        guard await link.has(.networkName), await link.has(.launch), await link.has(.accessPointState) else {
            throw BridgeError.networkJoinFailed("Diese Kamera öffnet ihr WLAN nicht über Bluetooth")
        }
        let counts = try await offerRaw()
        let network = try await Self.network(named: link)
        note("Photos: the camera names its network\(network.passphrase.isEmpty ? ", without a passphrase" : "")")
        // A camera that hands out new pictures counts them anew after that, and may open its own network for them. What it is
        // asked in the meantime is lost.
        if counts, try await shown(.newPictures)?.first == 1 { try await Task.sleep(for: retry) }
        if try await isItsOwnOpen() { return (network, true) }
        let end = ContinuousClock.now + patience
        for attempt in 1...Self.attempts where ContinuousClock.now < end {
            // A state from before the request says nothing about it.
            await link.forget(.accessPointState)
            try await link.write(Self.photos, to: .launch)
            if let state = try await opened(until: end) {
                note("Photos: network open at attempt \(attempt)")
                return (network, state == .handingOut)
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

    /// Looks at what is there before anything is asked for. A network for the card from a moment ago is about to close, and
    /// whoever joins that one finds it gone.
    private func isItsOwnOpen() async throws -> Bool {
        let start = ContinuousClock.now
        await link.forget(.accessPointState)
        var state = try await shown()
        guard state.isOpen || state == .opening else { return false }
        if state == .handingOut, endsItsOwn { try await link.write(Self.photos, to: .launch) }
        while state != .closed, state != .handingOut || endsItsOwn, ContinuousClock.now - start < retry * 10 {
            state = try await next().state
        }
        if state == .handingOut, !endsItsOwn {
            note("Photos: the camera's own network is open")
            return true
        }
        let passed = (ContinuousClock.now - start) / .seconds(1)
        note(String(format: "Photos: the network from before %@ after %.1f s", state == .closed ? "has closed" : "is still open", passed))
        // With pictures waiting the camera soon opens its own again.
        if state == .closed, !endsItsOwn { try await Task.sleep(for: retry) }
        return false
    }

    /// Nothing when the camera says no. One that says nothing at all may have opened its network all the same: joining tells.
    private func opened(until end: ContinuousClock.Instant) async throws -> State? {
        let asked = ContinuousClock.now
        var isShown = false
        while ContinuousClock.now < end {
            let (state, isNews) = try await next()
            if state.isOpen { return state }
            if state != .unknown { isShown = true }
            // Closed from the beginning says only that nothing has happened yet.
            if state == .closed, isNews || ContinuousClock.now - asked >= retry * 5 { return nil }
        }
        if isShown { return nil }
        note("Photos: no word from the camera about its network")
        return .unknown
    }

    /// The camera reports a change, and a report can get lost. So it is asked as well.
    private func next() async throws -> (state: State, isNews: Bool) {
        do {
            return (State(try await link.next(.accessPointState, within: retry)), true)
        } catch LinkError.timeout {
            return (try await shown(), false)
        }
    }

    private func shown() async throws -> State { try await shown(.accessPointState).map(State.init) ?? .unknown }

    /// Nothing where the camera does not show it.
    private func shown(_ characteristic: FujiCharacteristic) async throws -> Data? {
        do {
            return try await link.read(characteristic)
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            return nil
        }
    }

    /// Without RAW files. An X-E5 knows 1, 2 and 3 here and says no to 0 (read in its firmware), others know 0 and 1.
    static func withoutRaw(over link: any GattLink) async throws {
        var refusal: any Error = LinkError.timeout
        for off: UInt8 in [2, 0] {
            do {
                try await link.write(Data([off]), to: .rawOverNetwork)
                if try await link.read(.rawOverNetwork).first != 1 { return }
            } catch LinkError.closed {
                throw LinkError.closed
            } catch {
                refusal = error
            }
        }
        throw refusal
    }

    /// The camera lists RAW files only for someone who asked for them. Older cameras do not know the switch, and
    /// without it the JPEGs still come. True if something has changed.
    private func offerRaw() async throws -> Bool {
        guard await link.has(.rawOverNetwork) else {
            note("Photos: no switch for RAW files")
            return false
        }
        do {
            if try await link.read(.rawOverNetwork).first == 1 {
                note("Photos: RAW files were already offered")
                return false
            }
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            // Some cameras only take the switch and do not show it.
        }
        do {
            try await link.write(Data([1]), to: .rawOverNetwork)
            note("Photos: RAW files asked for")
            return true
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            note("Photos: the camera keeps its RAW files to itself")
            return false
        }
    }

    private static func text(_ data: Data) -> String {
        String(decoding: data.prefix { $0 != 0 }, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
