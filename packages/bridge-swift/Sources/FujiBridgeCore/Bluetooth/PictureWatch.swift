import Foundation

/// What has to outlive the app about pictures that come by themselves.
public protocol PictureMemory: AnyObject, Sendable {
    /// Somebody wants them. Without that nothing on a camera is changed for it.
    var isWanted: Bool { get }
    /// The cameras that were told so, by the number the system made up for them, and what each had said about RAW files
    /// before. That is put back when nobody wants the pictures any more.
    var told: [String: UInt8] { get set }
    /// Pictures wait on the camera.
    var isWaiting: Bool { get set }
}

/// New pictures that come by themselves: what the camera is told about that over Bluetooth, and what it reports. Read from
/// the firmware of an X-E5 1.12, and not tried on a camera yet.
public final class PictureWatch: @unchecked Sendable {
    private static let on = Data([0x01, 0x00])
    private static let off = Data([0x00, 0x00])

    private let memory: any PictureMemory
    /// One line for the log. Never a name, an id or a value of the camera.
    private let note: @Sendable (String) -> Void
    private let onReport: @Sendable (Bool) -> Void
    private let lock = NSLock()
    private var network: Bool?
    private var count = 0

    /// `onReport` hears each time whether pictures wait on the camera.
    public init(
        memory: any PictureMemory,
        note: @escaping @Sendable (String) -> Void = { _ in },
        onReport: @escaping @Sendable (Bool) -> Void = { _ in }
    ) {
        self.memory = memory
        self.note = note
        self.onReport = onReport
    }

    public var isWaiting: Bool { memory.isWaiting }
    /// What the camera last said about its own Wi-Fi.
    var isNetworkOpen: Bool? { lock.withLock { network } }
    /// How often it has said that pictures wait.
    var reports: Int { lock.withLock { count } }

    /// Every report of the camera passes here, whoever else waits for it.
    public func heard(_ state: FujiCharacteristic, _ report: Data) {
        guard memory.isWanted else { return }
        switch state {
        case .accessPointState:
            let isOpen: Bool? = switch NetworkLaunch.State(report) {
            case .open, .handingOut: true
            case .closed: false
            case .opening, .unknown: nil
            }
            let before = lock.withLock { () -> Bool? in
                defer { network = isOpen }
                return network
            }
            if isOpen != before, let isOpen { note("New photos: the camera's Wi-Fi \(isOpen ? "opens" : "closes")") }
        case .imageState:
            // One sign for all of them. The camera does not say how many there are.
            let isWaiting = report.first == 1
            if isWaiting { lock.withLock { count += 1 } }
            memory.isWaiting = isWaiting
            note("New photos: \(isWaiting ? "some wait" : "none wait")")
            onReport(isWaiting)
        default: break
        }
    }

    /// Everything has come that waited when the camera had reported so often. What it reported since then counts.
    func allCame(since known: Int) {
        if reports == known { memory.isWaiting = false }
    }

    /// Tells the camera what is wanted now. After every connection, because the camera may have been told otherwise, or was
    /// out of reach when somebody changed their mind.
    func settle(over link: any GattLink, of camera: String, anew: Bool = false) async {
        do {
            if memory.isWanted { try await ask(link, camera, anew: anew) } else { try await takeBack(link, camera) }
        } catch {
            note("New photos: not told to the camera, \(error)")
        }
    }

    /// Looking at the card has the camera offer its RAW files, and with the same switch every RAW file would come by itself.
    func cardWasOpen(over link: any GattLink) async {
        guard memory.isWanted, await link.has(.rawOverNetwork) else { return }
        do {
            try await link.write(Data([0]), to: .rawOverNetwork)
            note("New photos: without RAW files again")
        } catch {
            note("New photos: RAW files stay on, \(error)")
        }
    }

    /// What the camera says about its Wi-Fi now. Its reports can get lost.
    func lookAtNetwork(over link: any GattLink) async {
        guard let report = try? await shown(.accessPointState, by: link) else { return }
        heard(.accessPointState, report)
    }

    private func ask(_ link: any GattLink, _ camera: String, anew: Bool) async throws {
        guard await link.has(.newPictures) else { return note("New photos: this camera does not send them by itself") }
        // Before the order: the first picture after it would bring its RAW file along.
        if await link.has(.rawOverNetwork) {
            let now = try await rawOffered(link)
            if memory.told[camera] == nil { memory.told[camera] = now }
            if now != 0 { try await link.write(Data([0]), to: .rawOverNetwork) }
        } else if memory.told[camera] == nil {
            memory.told[camera] = 0
        }
        // Hearing it once more may have the camera open its own Wi-Fi, and then it does not hear who wants to look at its card.
        if !anew, try await shown(.newPictures, by: link)?.first == 1 {
            note("New photos: the camera still knows that it is to send them")
        } else {
            try await link.write(Self.on, to: .newPictures)
            note("New photos: the camera is told to send them")
        }
        if await link.has(.smallerOverNetwork), let small = try await shown(.smallerOverNetwork, by: link), small.first == 1 {
            note("New photos: the camera is set to make them smaller")
        }
        // What it reported while this device was away. Not every state can be read.
        for state in [FujiCharacteristic.accessPointState, .imageState] where await link.has(state) {
            if let report = try await shown(state, by: link) { heard(state, report) }
        }
    }

    private func takeBack(_ link: any GattLink, _ camera: String) async throws {
        guard let before = memory.told[camera] else { return }
        if await link.has(.newPictures) { try await link.write(Self.off, to: .newPictures) }
        if await link.has(.rawOverNetwork), try await rawOffered(link) != before {
            try await link.write(Data([before]), to: .rawOverNetwork)
        }
        memory.told[camera] = nil
        memory.isWaiting = false
        note("New photos: the camera is told to keep them")
    }

    private func rawOffered(_ link: any GattLink) async throws -> UInt8 { try await shown(.rawOverNetwork, by: link)?.first ?? 0 }

    /// Nothing where the camera does not show it.
    private func shown(_ characteristic: FujiCharacteristic, by link: any GattLink) async throws -> Data? {
        do {
            return try await link.read(characteristic)
        } catch LinkError.closed {
            throw LinkError.closed
        } catch {
            return nil
        }
    }
}
